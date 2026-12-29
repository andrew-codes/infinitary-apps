import type { Scenario } from "../mockProvider";

/**
 * An answer task with two questions up at once: its answer, a plan, and an
 * action the captain asked for. The captain asked that choosing on one never
 * takes the other away (outside request #1940), so the crewmate puts both up
 * in one turn and starts nothing on either choice.
 */
export const TWO_CARDS_MARKER = "plan it and ask me both:";
/**
 * The same ask, whose first card is a finished answer with Done instead of a
 * plan. A saved answer never holds its task, so an ordinary choice on the
 * question would close the task before Done: this question is marked
 * `continues`, which holds the task while it is up and closes nothing when
 * answered.
 */
export const ANSWER_BESIDE_MARKER = "measure it and ask me:";
export const TWO_CARDS_TITLE = "how to split the repository";
export const PLAN_CARD_TITLE = "Plan: split the repository in two";
export const PLAN_CHOICE = { id: "approve", label: "Approve the split" } as const;
export const ANSWER_CARD_TITLE = "The repository splits cleanly in two";
export const PRIVATE_CARD_TITLE = "Make the repository private?";
export const PRIVATE_CHOICE = { id: "make-private", label: "Make it private" } as const;

export const answerTwoCards: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
    const marker = [TWO_CARDS_MARKER, ANSWER_BESIDE_MARKER].find((words) => body.includes(words));
    if (!wantsStream || !marker) return undefined;
    if (hasToolResults) return { text: "done" };
    if (!latestUserTail.includes(marker)) return undefined;
    if (isFirstmate)
      return {
        calls: [
          {
            name: "spawn_crewmate",
            args: {
              title: TWO_CARDS_TITLE,
              goal: "Plan the split, and ask whether to make the repository private.",
              user_words: `${marker} ${TWO_CARDS_TITLE}`,
              constraints: [{ kind: "read-only" }],
            },
          },
        ],
      };
    return {
      calls: [
        {
          name: "emit_card",
          args: {
            id: "private",
            title: PRIVATE_CARD_TITLE,
            body: "<p>You asked me to make the repository private.</p><p>It hides the code and its issues from everyone outside the team.</p>",
            actions: [
              { ...PRIVATE_CHOICE, default: true },
              { id: "leave-public", label: "Leave it public" },
            ],
            ...(marker === ANSWER_BESIDE_MARKER ? { continues: true } : {}),
          },
        },
        {
          name: "emit_card",
          args:
            marker === ANSWER_BESIDE_MARKER
              ? {
                  id: "answer",
                  title: ANSWER_CARD_TITLE,
                  body: "<p>The app and its website share no code.</p><p>Each can keep its own history.</p>",
                  answering: true,
                }
              : {
                  id: "plan",
                  title: PLAN_CARD_TITLE,
                  body: "<p>I recommend two repositories: the app and its website.</p><p>Each keeps its own history and its own releases.</p>",
                  actions: [
                    { ...PLAN_CHOICE, default: true },
                    { id: "keep-one", label: "Keep one repository" },
                  ],
                },
        },
        { name: "report", args: { text: "The plan and the privacy question are each on a card." } },
      ],
    };
  };
