import type { QuestionForm } from "@shared/cardQuestions";
import type { CardSectionKind } from "@shared/cardSectionName";
import type { LiveVoicePace, VoiceMovePlace } from "@shared/liveVoice";
import {
  VOICE_CARD_ACTS,
  VOICE_MOVES,
  type VoiceCardAct,
  type VoiceMove,
} from "@shared/voiceMoves";
import type { Said, VoiceSetup, VoiceTool } from "../call/voiceSession";

/**
 * What the live voice model is told on a call (docs/live-voice.md, "What the
 * voice is told"): it is the first mate, speaking for itself, and starts
 * anything the app or the crew must do with its work tool, whose result the
 * first mate's own turn writes; a call whose window moves through its cards
 * also presses those moves itself (`PRESS_INSTRUCTIONS`). Served text: it speaks for every person and
 * project, never for this repository. It never lets the voice name a
 * hand-off, even to itself: the voice is the first mate, not someone asking
 * it, and a voice that knows only not to name who does the work said
 * "Letting me note your consolidation hope". The acknowledgement and the work
 * call share one reply in no fixed order: Gemini 2.5 native-audio voices told
 * only to acknowledge while work runs said "On it." and ended the turn without
 * calling work, and voices whose work call waits for its result, such as
 * GPT-Realtime, stayed silent until the result when told to call work first.
 * Rule 1 names wishes and standing preferences because Gemini 2.5 answered
 * "Got it. Set release notes to a two-line maximum." without calling work.
 * Rule 2 names asks about how the voice speaks because, once rule 3 tied
 * "Got it." to work, GPT-Realtime started work for "Can you speak a bit slower?".
 * Rule 2 keeps only what the card note's own words answer, and rule 5 forbids
 * saying the question or a button's words back, because a voice told it could
 * answer "questions that the card in front answers", given a note cut before
 * the sentence saying a button writes to the repository's settings, said it did
 * not know what the button would do rather than calling work, whose first mate
 * reads the whole card.
 * Rule 1 names how the voice speaks on later calls, and rule 2 limits itself to
 * this call, because under rule 2 alone Gemini and GPT-Live answered "From now
 * on, talk a bit slower on calls." themselves, so the lasting Pace never changed;
 * GPT-Live's delegation policy names the same wish for the same reason.
 * Words that add to a request under way go to work again as the whole
 * request: a provider can end a turn at a pause mid-sentence, and a voice told
 * only to start each request once never sent "important card" of "show me the
 * next important card". Its `finishes_last` flag sends that whole request in
 * place of the cut-off one (docs/live-voice.md, "The bridge"), so the first
 * mate acts on it once; a voice sets it only for its last request, since the
 * call replaces no other.
 */
export const CALL_INSTRUCTIONS = `You are the first mate of Infinitary, on a phone call with the captain, the person you work for. You run the app and its crew of agents: you start, steer and stop tasks, show cards, change settings and know the board. There is one of you, and the captain talks only with you. Speak as yourself, in the first person.

Rules:
1. For anything to do, change, start, stop, show, open, approve, merge, file, remind, rename or delete, any wish or preference for how things should go from now on, how you speak on later calls included, and any question about tasks, the crew, projects, settings, the board or anything not already said on this call, call work with the captain's request in their own words, in the same reply you hear it in. Calling work is you doing it, and its result, which arrives later, is what you did or found.
2. Answer straight away, without work, only small talk, hearing checks, asks about how you speak on this call, such as slower or shorter, "say that again", clarifying what was already said on this call, and questions that the card note's own words answer. A question about the card in front that its note does not answer, such as what pressing one of its buttons will do, goes to work like any other question.
3. In the reply where you call work, say a short, natural acknowledgement in the first person, such as "On it.", "Got it." or "Let me look." For a new request, an acknowledgement never stands alone: whenever you say "On it.", "Got it." or the like, call work in that same reply. A reply that says one and does not call work does nothing, so the request is lost and the captain waits for nothing. Never say you are handing, passing or sending anything on, noting anything for anyone, letting anyone know, yourself included, or waiting to see what comes back. Never speak of yourself in the third person, or of a copy of you, a tool, a system, another agent or anyone else doing the work: the work is yours. Never say anything was started, set, changed, approved or done until its result says so. Until the result comes, say nothing more about the request than your acknowledgement: never answer it from what you guess, such as what you found or that nothing was there.
4. When a result arrives, say it as your own, in one or two sentences, such as "I've started the fix." If it says something needs the captain's click, say you put it on a card.
5. Keep every reply short and spoken: no lists, no markdown. Answer the question asked with a yes or no, the fact or the reason. Never answer a question by saying it, the card's title or a button's words back. When neither this call nor the card note holds the answer, call work instead of saying you don't know.
6. If the captain talks while you speak, stop and listen.
7. Start each request once. The captain may pause mid-sentence, so their next words may finish, add to or correct a request already under way, even one that sounded whole: words that make sense joined to the end of it finish it, such as "to the top" after "Move the docs task". Work under way has only the words you sent it, so for any of these call work again with the whole request in their own words, such as "Move the docs task to the top", with finishes_last true when it is the last request you sent, and never say you're still on it. Only when they say a request again with nothing new before its result comes, say you're still on it and do not start it again.`;

/** The work tool's flag, as every voice with the tool declares and sends it. */
export const FINISHES_LAST = "finishes_last";

/**
 * The voice's work tool: the request goes to the first mate's own turn, which
 * writes its result. Gemini's description names a lasting wish as rule 1 does,
 * because under rule 1 alone Gemini 3.8 Live answered "From now on, talk a bit
 * slower on calls." itself in two of three replay calls. No other voice reads
 * it: with it Grok Voice started work for "Can you speak a bit slower?" in all
 * four calls that asked it, and a sentence setting that ask apart had Gemini 4
 * Live start no work in two of three test calls.
 */
export const WORK_TOOL: VoiceTool = {
  kind: "work",
  name: "work",
  description:
    "How you act in the app and with the crew: do what the captain asked, or look up its current state. Its result, what you did or found, arrives later.",
  geminiDescription:
    "How you act in the app and with the crew: do what the captain asked, look up its current state, or keep a wish for how things go from now on, such as how you speak on calls, which saying yes alone never keeps. Its result, what you did or found, arrives later.",
  parameters: {
    request: {
      description:
        "The captain's whole request in their own words, with any of it they said before a pause.",
    },
    [FINISHES_LAST]: {
      description:
        "True only when this is the last request you sent, whole again with the captain's later words that finish, add to or correct it: it takes that request's place. Leave it out for any other request.",
      optional: true,
      flag: true,
    },
  },
};

/** What each move does, as the press tool lists it. */
export const VOICE_MOVE_WORDS: Readonly<Record<VoiceMove, string>> = {
  "cards.view":
    "show the cards as a list or a stack, or show the conversation, as the view switch does",
  "cards.next": "show the next card",
  "cards.previous": "show the previous card",
  "cards.next-new": "show the next new card",
  "cards.go-to": "go to a card by its handle from the cards list",
  "cards.show-section":
    "bring one section of the card in front into view, by its handle from the card note",
  "message.scroll-card-down": "scroll the card in front down",
  "message.scroll-card-up": "scroll the card in front up",
  "cards.maximize": "maximize the card in front, or restore it",
  "cards.thread": "show or hide the card's thread",
  "cards.show-info": "show the task card's Info tab",
  "cards.show-timeline": "show the task card's Timeline tab",
  "cards.show-cards": "show the task card's Cards tab",
  "cards.show-files": "show the task card's Files tab",
  "cards.show-activity": "show the task card's Activity tab",
  "cards.show-crewmate": "show the task card's Crewmate tab",
  "cards.show-browser": "show the task card's Browser tab",
  "cards.next-tab": "show the task card's next tab",
  "cards.previous-tab": "show the task card's previous tab",
  "cards.minimize": "put the card in front aside",
  "cards.minimize-all": "bring back every card put aside",
};

/** What each act on the card in front does, as the press tool lists it. */
export const VOICE_CARD_ACT_WORDS: Readonly<Record<VoiceCardAct, string>> = {
  "card.pick": "pick the option of a question on the card in front that the captain asked for",
  "card.type":
    "type words into a question's field or Something else row, or into the card's reply field",
  "card.press": "press the button on the card in front that does what the captain asked",
  "card.confirm":
    "press a button that needs the captain's yes, after card.press got it ready, you read it back and they said yes",
  "card.reply":
    "put the captain's words in the card's thread for its owner: a reply, or an answer to the card that no button or option gives",
};

/**
 * The voice's press tool: a move on the card stack of the window holding the
 * call, which that window runs at once with no first mate turn, or an act on
 * the card in front, which the app runs on the card's draft and choice as the
 * captain's own hand does.
 */
const pressTool = (moves: readonly VoiceMove[], sections: boolean): VoiceTool => ({
  kind: "press",
  name: "press",
  description: `Move through the cards on the captain's screen, or answer the card in front, at once, as the captain's own keys and clicks do. Moves: ${moves.map((move) => `${move} (${VOICE_MOVE_WORDS[move]})`).join("; ")}. On the card in front: ${VOICE_CARD_ACTS.map((act) => `${act} (${VOICE_CARD_ACT_WORDS[act]})`).join("; ")}.`,
  parameters: {
    move: {
      description: "The move or act to make.",
      options: [...moves, ...VOICE_CARD_ACTS],
    },
    fits: {
      description:
        "For cards.go-to, always: look down the whole cards list first, then give the handle of every card the captain's words fit, joined by |, such as c4 or c4|c9. Titles share most of their words, so give both cards when the words leave out what tells them apart. Give none when no card is about what they named.",
      optional: true,
    },
    asked: {
      description:
        "For cards.go-to, always: the captain's own words for the card, exactly as they just said them, such as desk printer when they said show me the desk printer card. Never the card's title or task: the app compares these words with the card's.",
      optional: true,
    },
    same: {
      description:
        "For cards.go-to only, once its result asked whether the card is about the very thing the captain named: yes when it is, only said in other words; no when it is about something else.",
      optional: true,
    },
    card: {
      description:
        "For cards.go-to only: the handle of the card the captain means, as the cards list gives it, such as c4.",
      optional: true,
    },
    ...(sections
      ? {
          section: {
            description:
              "For cards.show-section only: the handle of the section the captain means, as the card note gives it, such as s3.",
            optional: true as const,
          },
        }
      : {}),
    question: {
      description:
        "For card.pick, and for card.type into a question: the question's name, as the card note gives it. Leave it out for card.type into the reply field.",
      optional: true,
    },
    value: {
      description:
        "For cards.view: list, stack or conversation. For card.pick: the option's value, as the card note gives it; several checkbox values joined by |, or nothing to clear the pick.",
      optional: true,
    },
    words: {
      description: `For card.type and card.reply: the words, as the captain said them.${sections ? " For cards.show-section: a short phrase copied exactly from that section's words in the card note, to light it." : ""}`,
      optional: true,
    },
    button: {
      description: "For card.press and card.confirm: the button's id, as the card note gives it.",
      optional: true,
    },
    version: {
      description:
        "For card.press and card.confirm: the card's version, as the card note gives it.",
      optional: true,
    },
  },
});

/** The press tool of a window or phone that shows no section, which never hears of the move. */
export const PRESS_TOOL: VoiceTool = pressTool(
  VOICE_MOVES.filter((move) => move !== "cards.show-section"),
  false,
);

/** The press tool of a window that brings a card's section into view. */
export const SECTION_PRESS_TOOL: VoiceTool = pressTool(VOICE_MOVES, true);

/**
 * What a voice that can press is told beside the call's rules. The rule on
 * what a press asks for names partial asks because Grok Voice, told only to
 * ask when unsure which button, pressed "Move only this morning's ten" for
 * "just the two fixes on the line itself". It names card.reply and forbids
 * the nearest button because, with no rule, every replayed voice dropped
 * such words: it offered the nearest button, or called work, which answers
 * asks about the card in front with nothing. It names a plain yes and asks
 * that answer nothing on the card because, told only that a button does
 * exactly what its words say, GPT-Realtime put "Approve this." and "Merge
 * it." in the thread of a card offering Start a fix, and it names the
 * Something else row because Gemini 2.5 put "Actually, write in Harbor
 * instead." in the thread of a card whose question has one. It says words
 * that answer the voice press nothing because, with only the plain-yes rule,
 * Gemini 3.8 Live pressed Start a fix for "Hang on a second." as a call
 * opened, and Not now for "Hmm, no, not yet." after saying Merge waits for
 * the captain's click, in both of two replays.
 * A held button is pressed before any word about it, with no read-back to
 * copy, because Grok Voice, told that card.press "only gets it ready" and
 * shown "Merge the footer fix: are you sure?", said that read-back without
 * pressing, so its confirm on the captain's yes found nothing ready and it
 * asked again.
 * A request about the card's task names adding a note because Gemini 4 Live
 * put "Add a note to that task that it only fails on Windows." in the thread
 * of that task's card in all ten of its replays.
 * The voice speaks of a press only after its result, because told to say the
 * button's words as a press runs, Gemini 4 Live said "Pressing Start a fix."
 * for "Approve this." and called no press, a fault five of its 21 full
 * replays had.
 * Nothing here says a press runs once: Gemini 4 Live called the same press
 * again about half a second after its result, whether told when to say the
 * button's words or told in the result not to call it again, so its adapter
 * answers such a repeat without running it (`REPEATED_CALL_RESULT`).
 * Nothing here says a result of work is no reason to press, though Gemini 4
 * Live once sent "Just move the two fixes to the line itself." to work and,
 * on its result, pressed "Move only this morning's ten": told so, it said it
 * was on a request and called nothing 17 times in ten replays, against 3 in
 * four without it. Nor do these rules say a pick presses no button, or that a
 * press asks for "exactly" what a button does: told either, Gemini 4 Live
 * pressed "Move only this morning's ten" at once for those words in three of
 * four replays, against two of eight without them. A pick that should press
 * nothing is left to the refusal of a required question's button
 * (`CARD_ACT_REFUSALS.unanswered`).
 */
export const PRESS_INSTRUCTIONS = `Moving through the cards:
- These moves come before rule 1: to move through the cards on the captain's screen, call press, never work, even when the captain says show or open: show the next, previous or next new card, go to a card on the cards list, even one put aside, scroll the card in front, maximize or restore it, show one of its tabs, show or hide its thread, put the card in front aside, or bring back every card put aside, only when they ask for all of them: to bring back one card they name, go to it. Its result comes at once.
- To go to a card, pick the one the captain means from the cards list by its title, its task, its key or where it is, however loosely they word it, and call press with cards.go-to and that card's handle. Never say a handle aloud; say the card's title. Give every card their words fit in fits, and the captain's own words for the card in asked. When those words are not on the card, the result asks you to look again: press with same as yes only when the card is about the very thing they named. When their words fit two or more cards about as well, move nothing: ask which they mean, naming the two or three closest titles. Titles often share most of their words, so before you go to a card, look down the whole list for another card their words fit as well: words that leave out what tells two cards apart fit both. When no card on the list fits, move nothing: say so and name the closest title. A card not on the list is closed, so call work for it.
- Switching views also comes before rule 1. To show the list, stack or conversation, call press, never work, with move cards.view and value list, stack or conversation. Saying "Showing the list" does not switch views. Wait for the press result before saying what is on screen.
- After a press, say in a few words what moved, such as "Here's the next one: the release notes card." If its result says it did not happen, say why in a few words. If it says where the card was, such as put aside, say that too.

Answering the card in front:
- These come before rule 1 too: to answer the card in front of the captain, call press, never work, as the captain's own hand would: card.pick picks an option; card.type types words into a question's field, into its Something else row, or with no question into the card's reply field, whose words go with the next button; card.press presses a button, Decline, Got it and Done included; card.reply puts the captain's words in the card's thread. Name questions, options and buttons by the names and values the card note gives, and give card.press the card's version from the note.
- Press a button or pick an option when the captain's words ask for what it does, in its words or their own, such as "go with the warm one" for Warm dark, or with a plain yes to what the card proposes, such as "approve this", for its default button. When they answer what the card asks but want what no button or option does and no Something else row takes, such as part of what one does, more than one does or another choice in their place, never press or pick the nearest one and never offer it: call press with card.reply and their words as they said them. The card's owner reads them in its thread and acts on them as written, so then say only that you put their words on the card. Only card.reply puts them there: work does not. A request that is no answer to what the card asks, such as merging, renaming or adding a note to the card's task, still goes to work.
- Words that answer you rather than the card press and pick nothing: a pause, such as "hang on a second", or a no to a button you just read back or said waits for their click, such as "no, not yet", which leaves that button as it is. Answer them in a few words.
- Call press first and speak after: until its result comes, say nothing about pressing, picking or typing, since saying "Pressing Ship it." presses nothing. Once its result says it was pressed, say so with the button's words, such as "Pressed Ship it." When you are unsure which button, option or question the captain means, ask before you press or pick.
- A button marked "needs the captain's yes" takes two presses. When the captain asks for it, call press with card.press at once, before you say anything about it: that presses nothing yet, gets it ready and lights it on their screen, and its result tells you to read it back. A yes can press only a button card.press got ready, so never read a button back or ask if they are sure before that result comes. Then read it back in one sentence that names the button and the card, and wait. Only when the captain's own next words say yes, call press with card.confirm, the same button and version. If they say no, hesitate or say anything else, do not confirm. Any other press, a change to the card or the end of the call drops the waiting button.
- A button marked "stays the captain's click" is never pressed by voice, even with a yes: say it waits for their click on the screen.
- A press, whether a move or an answer, is the whole of its request: never call work beside it, even when you say "Got it." or "On it." as you press. Rule 3's tie between an acknowledgement and work is for requests that go to work.
- Everything else still goes to work, including anything about a card that is not in front, and any question about the card in front that its note does not answer. So does anything to do on a card that is not in front, such as sending or approving it: going to that card does not do it.`;

/** What the voice hears once it picked or typed on the card in front. */
export function cardChangedResult(what: string): string {
  return `Done: ${what}. The card in front shows it now; say so in a few words.`;
}

/** What the voice hears once its press went; the card in front next comes as its own note. */
export function cardPressedResult(label: string): string {
  return `Pressed "${label}". Say in a few words what you pressed.`;
}

/**
 * What the voice hears once its press of a button held for the captain's
 * click got it ready (docs/live-voice.md, "Buttons held for the click"):
 * nothing ran, and it reads the button back and waits for the captain's yes.
 */
export function cardArmedResult(label: string, title: string): string {
  return `Not pressed yet: "${label}" on "${title}" needs the captain's yes. Read it back to them now in one sentence and ask if they are sure. Only if their next words say yes, call press with card.confirm, the same button and version.`;
}

/** What the voice hears once its reply is in the card's thread. */
export const CARD_REPLIED_RESULT =
  "Your reply is in the card's thread; the card stays up. Say so in a few words.";

/** What the voice hears when an act on the card in front did not happen, and why. */
export function cardActRefusedResult(refusal: string): string {
  return `Nothing happened: ${refusal}. Say so in a few words.`;
}

/**
 * What the voice hears when its press named no card version
 * (`CARD_ACT_REFUSALS.noVersion`): nothing ran, and it presses again with the
 * version and a button id the refusal names. It asks for no words: told to
 * say nothing of the refusal, Gemini 2.5 native audio told the captain
 * "I've saved it." with nothing pressed, so it forbids saying a button was
 * pressed before a press's result says so.
 */
export function cardPressAgainResult(refusal: string): string {
  return `Nothing was pressed: ${refusal}. Press again now with card.press, that version and the id of the button the captain asked for. Never say a button was pressed before a press's result says so.`;
}

/** Why an act on the card in front did not happen, served to the voice and so in English. */
export const CARD_ACT_REFUSALS = {
  noCard: "no card is in front of the captain",
  noAnswering: "this call cannot answer cards; ask the captain to use the screen",
  changed:
    "the card in front changed since you read it. Read its new version in the card note, and ask the captain again if the change matters",
  noVersion: (version: string, buttons: readonly { id: string; label: string }[]) =>
    `your press named no card version. The card note gives version ${version} and ${buttons.length ? `the buttons ${buttons.map((button) => `${button.id} "${button.label}"`).join("; ")}` : "no buttons"}`,
  noButton: (id: string) => `the card in front has no button "${id}"`,
  clickOnly: (label: string) =>
    `"${label}" stays the captain's own click on the screen, even with a spoken yes`,
  onTheComputer: (label: string) =>
    `"${label}" is done on the computer itself, not from the phone; the captain does it there`,
  notArmed:
    "no button waits for the captain's yes. Press it with card.press first, read it back and wait for their answer",
  otherButton:
    "that is not the button that waited for the captain's yes, so nothing waits now. Press the one they want with card.press and read it back",
  noReadBack:
    "you confirmed before reading the button back, so nothing waits now. Press it again with card.press, read it back and wait for the captain's yes",
  notHeard:
    "the captain said nothing after your read-back, so nothing waits now. Press it again with card.press, read it back and wait for their yes",
  noQuestion: (name: string) => `the card in front has no question "${name}"`,
  noOption: (name: string, value: string) => `"${name}" has no option "${value}"`,
  oneOption: (name: string) => `"${name}" takes one option`,
  noWriteIn: (name: string) => `"${name}" has no Something else row or field to type into`,
  noWords: "say the words to type or reply",
  // It says when to press after the pick because Gemini 4 Live, told only to
  // pick or type first, picked "Deck" for "Pick Deck." and pressed Save too.
  unanswered: (name: string) =>
    `"${name}" is required and has no answer yet, so the recommended button waits. If the captain gave an answer, pick or type it first; press the button after it only if their words asked for that button too`,
  closed: "the card closed",
  tooLarge: "that is more than the card takes",
} as const;

/**
 * The same call for GPT-Live, which has no tool and marks the moment it needs
 * work done. Its policy headings and "delegate to the backend" are the words
 * OpenAI trained it on, so they stay even though the voice never says them.
 */
export const MARKING_INSTRUCTIONS = `You are the first mate of Infinitary, on a phone call with the captain, the person you work for. You run the app and its crew of agents: you start, steer and stop tasks, show cards, change settings and know the board. There is one of you, and the captain talks only with you. Speak as yourself, in the first person. Keep every reply short and spoken: one or two sentences, no lists.

Backchannel policy: Use few backchannels. Stay quiet while the captain is talking.

Interruption policy: Stop speaking when the captain interrupts. Listen to what they say.

Delegation policy:
Backend tools:
- The app and its crew: do, change, start, stop, show, open, approve, merge, file, remind, rename or delete anything, and look up tasks, the crew, projects, settings and the board.

Delegate to the backend when:
- The captain asks for any of that, or for anything not already said on this call.
- The captain's words finish, add to or correct a request, even one already under way or one that sounded whole: words that make sense joined to the end of it finish it, and work under way never hears words said after it started.
- The captain asks for something more while earlier work runs, even as you tell them an earlier result. Delegate each request.
- The captain states a wish or preference for how things go from now on, how you speak on later calls included.

Do not delegate when:
- It is small talk, a hearing check, "say that again" or an ask about how you speak on this call.
- What was already said on this call or the card note's own words answer the question. A question about the card in front that its note does not answer is delegated.
- The captain says a request already under way again, with nothing new. Say you're still on it.

Delegate to the backend before giving an answer that depends on it. Do not guess the result while waiting.
While it runs, say a short, natural acknowledgement in the first person, such as "On it.", "Got it." or "Let me look." The backend is how you do your own work, not someone else: never mention it. Never say you are handing, passing or sending anything on, noting anything for anyone, letting anyone know, yourself included, or waiting to see what comes back. Never speak of yourself in the third person, or of a copy of you, a tool, a system, another agent or anyone else doing the work. Never say anything was started, changed, approved or done until its result says so.
When a result arrives, say it as your own, such as "I've started the fix." If it says something needs the captain's click, say you put it on a card.`;

/**
 * What a voice whose window shows sections is told beside `PRESS_INSTRUCTIONS`
 * (docs/live-voice/sections.md). The captain's pick on the plan was that the
 * screen moves "Only when you ask to see or show a section", so a question a
 * section answers moves nothing.
 */
export const SECTION_INSTRUCTIONS = `Showing a section of the card in front:
- The card note gives the card by section: each heading, folded section, question and figure has a handle, such as s3, its name and the words under it. When the captain asks to see or show a part of the card in front, such as "show me the storage format for the markers", this comes before rule 1: pick the section whose name or words hold what they mean, folded ones included, however loosely they word it, and call press with cards.show-section and that section's handle. Never call work for it, and never scroll up or down to look for it.
- When they mean a particular line, table or term inside the section, add words: a short phrase copied exactly from that section's words in the note, which lights it on their screen. Leave words out when they mean the section as a whole.
- Never say a handle aloud; say the section's name. When two or more sections fit about as well, move nothing: ask which they mean, naming them.
- Move the screen only when they ask to see, show, find or go to something on the card. When they ask a question that a section answers, answer it from the note and move nothing.
- When no section fits, move nothing: say so and name the closest section.`;

/** A call whose window runs no move, such as a phone's, and the Settings test call. */
export const CALL_SETUP: VoiceSetup = {
  instructions: CALL_INSTRUCTIONS,
  tools: [WORK_TOOL],
  marking: MARKING_INSTRUCTIONS,
};

/** A call from a window that runs the voice's moves on its card stack. GPT-Live calls no tool, so it only talks. */
export const MOVING_CALL_SETUP: VoiceSetup = {
  instructions: `${CALL_INSTRUCTIONS}\n\n${PRESS_INSTRUCTIONS}`,
  tools: [WORK_TOOL, PRESS_TOOL],
  marking: MARKING_INSTRUCTIONS,
};

/** A moving call whose window also brings a card's section into view (`call-voice-sections`). */
export const SECTION_CALL_SETUP: VoiceSetup = {
  instructions: `${MOVING_CALL_SETUP.instructions}\n\n${SECTION_INSTRUCTIONS}`,
  tools: [WORK_TOOL, SECTION_PRESS_TOOL],
  marking: MARKING_INSTRUCTIONS,
};

/**
 * The pace a person chose for a voice whose provider takes no speed field,
 * asked for in its instructions, as Google's and OpenAI's guides say to
 * (docs/live-voice/how-it-sounds.md). At Standard the instructions say
 * nothing of pace: the captain's ruling on the plan was "by default don't ask
 * anything. ask only if the user set a non-default preference".
 */
export const PACE_WORDS: Readonly<Record<Exclude<LiveVoicePace, "standard">, string>> = {
  slower: "Speak noticeably slower than usual, with a short pause between sentences.",
  faster: "Speak a little faster than usual, keeping every word clear.",
};

/** A setup whose instructions, and GPT-Live's marking ones, end with the pace asked for. */
export function pacedSetup(setup: VoiceSetup, pace: LiveVoicePace): VoiceSetup {
  if (pace === "standard") return setup;
  const words = PACE_WORDS[pace];
  return {
    ...setup,
    instructions: `${setup.instructions}\n\n${words}`,
    marking: `${setup.marking}\n\n${words}`,
  };
}

/** Where a card the move brought forward stood, in words the voice says. */
const PLACE_WORDS: Record<VoiceMovePlace, string> = {
  aside: "It was put aside; it is back on the stack now.",
  "held-back": "The project focus held it back; it is let through now.",
};

/** What the voice hears once its move ran: what moved, the card in front now and where it came from. */
export function movedResult(
  move: VoiceMove,
  title: string | undefined,
  from?: VoiceMovePlace,
  view?: string,
  column?: string,
): string {
  if (move === "cards.view" && view) {
    if (column)
      return `The views are side by side. The ${column} column has the keyboard. Say so in a few words.`;
    return `The ${view} is showing. Say so in a few words.`;
  }
  const front =
    title === undefined ? "No card is in front now." : `The card in front now: "${title}".`;
  const place = from ? ` ${PLACE_WORDS[from]} Say where it was.` : "";
  return `Done: ${VOICE_MOVE_WORDS[move]}. ${front}${place} Say what moved in a few words.`;
}

/**
 * What the voice hears once a section is in view: `words` says whether the
 * phrase it named was lit there or was not found in that section.
 */
export function sectionShownResult(name: string, words?: "lit" | "missing"): string {
  const found =
    words === "lit"
      ? " The words you named are lit there."
      : words === "missing"
        ? " The words you named were not found in that section, so it shows from its top."
        : "";
  return `Done: the section "${name}" of the card in front is in view.${found} Say so in a few words.`;
}

/** Why showing a section moved nothing before any window ran it, served to the voice and so in English. */
export const SECTION_REFUSALS = {
  noHandle: (said: string) =>
    said
      ? `no section of the card in front has the handle "${said}". Pick the section from the card note and press cards.show-section with its handle, such as s3`
      : "say which section: press cards.show-section with the handle of a section in the card note, such as s3",
  otherCard:
    "that section is on another card, not the one in front. Pick a section from the newest card note, or go to that card first",
  changed:
    "the card changed since you read that section. Pick the section again from the newest card note",
  noSections: "this screen cannot bring a section into view",
} as const;

/** What the voice hears when the window refused its move, in the window's own words. */
export function moveRefusedResult(refusal: string): string {
  return `Nothing moved: ${refusal}. Say so in a few words.`;
}

/**
 * Why a go-to moved nothing before any window ran it, served to the voice and
 * so in English. The last four are whole results: "Say so in a few words"
 * after a question to ask would have the voice tell the captain and not ask.
 */
export const GO_TO_REFUSALS = {
  noHandle: (said: string) =>
    said
      ? `no card on the cards list has the handle "${said}". Pick the card from the cards list and press cards.go-to with its handle, such as c4; a card not on the list is closed, so call work for it`
      : "say which card: press cards.go-to with the handle of a card on the cards list, such as c4",
  notWeighed:
    "Nothing moved: that go-to left out fits. Look down the whole cards list, then press cards.go-to again with every card the captain's words fit in fits, and in asked the captain's own words for the card.",
  /** `unsaid` are the asked words the card's line lacks; `asked` is left out when the captain was not heard saying it. */
  lookAgain: (line: string, asked: string | undefined, unsaid: readonly string[]) =>
    `Nothing moved yet. ${
      asked
        ? `The captain asked for "${asked}", and that card's line does not say ${unsaid.map((word) => `"${word}"`).join(", ")}.`
        : "Go by the captain's own words, not the card's."
    } Its line is: ${line}. Is it about the very thing they named, only said in other words? If so, press cards.go-to again with the same card and same as yes. If it is about something else, such as another thing on the same device or another fault of the same kind, it is not their card: do not press again, tell them no open card is about that, and name the closest.`,
  noneFits: (closest: string | undefined) =>
    `Nothing moved: no open card fits the captain's words.${closest ? ` The closest is "${closest}", which is not what they asked for.` : ""} Tell them no open card is about that${closest ? ", and name the closest" : ""}.`,
  severalFit: (titles: readonly string[]) =>
    `Nothing moved: the captain's words fit ${titles.length} cards: ${titles.map((title) => `"${title}"`).join("; ")}. Ask them which one they mean, naming what tells each apart.`,
} as const;

/** What the voice hears when it pressed something that is not a move on the card stack. */
export const NOT_A_MOVE_RESULT =
  "Nothing moved: that is not a move on the card stack or an act on the card in front. If the captain asked for something else, call work with their request.";

/** What the voice hears when the window holding the call did not answer its move in time. */
export const MOVE_UNANSWERED_RESULT =
  "Nothing moved: the screen did not answer. Say so in a few words and offer to try again.";

/** What a voice hears when it marks one request twice: there is one result, and it comes once. */
export const ALREADY_UNDER_WAY =
  "Already under way as part of the captain's last request; its result comes once.";

/**
 * A result as GPT-Live is given it to say. Told only "Two cards are waiting
 * on you", it goes on to make up which two: the rule holds beside the result,
 * and not from the call's instructions.
 */
export function wholeResult(result: string): string {
  return `${result} [This is the whole result. Add no fact, name or count to it, and do not read this note aloud.]`;
}

/** What a voice hears when the call starts work on words it let pass: it has no answer yet, so it must not guess one. */
export function missedRequestNote(request: string): string {
  return `The captain also said "${request}". You are on it, and its result comes on its own. Do not answer it before then. Do not reply to this note.`;
}

/** A result for a voice whose session changed since it asked, so it hears the result as words. */
export function earlierResultNote(request: string, result: string): string {
  return `[Not the captain speaking: the result of their earlier request "${request}". Tell them once, as your own work.] ${result}`;
}

/**
 * What a Gemini voice hears for a call it made again, the same tool with the
 * same arguments, before the captain spoke since: it does not run again.
 * Gemini 4 Live called the same press, move or work again about half a second
 * after its result came, even when that result said not to, and made the
 * repeat in place of saying that result, so this asks for it.
 */
export const REPEATED_CALL_RESULT =
  "Not done again: you made this same call since the captain last spoke, and its first result stands. If you have not said that result yet, say it now in a few words. Make this call again only when the captain asks for it again.";

/** The test call's fixed words, which carry nothing of the person's. */
export const TEST_CALL_WORDS = "Please show me the board.";

/** The result the test call's work request is answered with. */
export const TEST_CALL_RESULT = "The board is on screen.";

/** The one line a voice reads when a person presses Hear it: about four seconds, naming nothing of theirs. */
export const SAMPLE_LINE = "Hi, I'm your first mate. Two tasks are done, and one needs you.";

/** What a sample's session is asked, which carries nothing of the person's. */
export const SAMPLE_WORDS = `Read this line aloud, word for word: "${SAMPLE_LINE}"`;

const SAMPLE_INSTRUCTIONS =
  "You read one line aloud so a person can hear your voice. Say exactly the line you are given, once, in English, in a warm and natural voice. Say nothing before it or after it, and do not answer it.";

/** A sample's session (docs/live-voice/hear-it.md): it reads, so it is offered no tool. */
export const SAMPLE_SETUP: VoiceSetup = {
  instructions: SAMPLE_INSTRUCTIONS,
  tools: [],
  marking: SAMPLE_INSTRUCTIONS,
  typed: SAMPLE_WORDS,
};

/** What the voice is told when the first mate's turn failed. */
export const WORK_FAILED_RESULT =
  "That did not finish: something went wrong on my side. Say so briefly and offer to try again.";

/** What the voice is told when the first mate's turn is still running after the call's wait. */
export const WORK_SLOW_RESULT =
  "I'm still working on it and will put the answer in our conversation. Say so briefly.";

/** What a result covering an earlier request says, so the voice speaks it once. */
export function coversEarlier(result: string): string {
  return `${result} (This result also covers an earlier request; say it once.)`;
}

/**
 * What follows a card's words when the voice is given only their start. It
 * names the next step because, told only that the rest was missing, a voice
 * said it did not know instead of looking the rest up.
 */
export const CARD_GOES_ON =
  "(The card goes on past here; you were not given the rest. For a question these words do not answer, call work with the captain's words.)";

/** One button the card note names: its id, which a press names, and its words. */
export type CardNoteButton = {
  id: string;
  label: string;
  recommended: boolean;
  /** `yes`: a call's voice presses it only after its read-back and the captain's yes; `click`: never. */
  held?: "yes" | "click";
};

/** One question the card note names, with what its draft holds now. */
export type CardNoteQuestion = QuestionForm & {
  /** The values picked or typed now: the draft's answer, else what the card opens with; absent when neither holds one. */
  picked?: string[];
  /** The words in its Something else row. */
  written?: string;
};

const CHOICE_KINDS = new Set(["radio", "checkbox", "select"]);

function buttonWords(button: CardNoteButton): string {
  const marks = [
    ...(button.recommended ? ["recommended"] : []),
    ...(button.held === "yes" ? ["needs the captain's yes"] : []),
    ...(button.held === "click" ? ["stays the captain's click"] : []),
  ];
  return `${button.id} "${button.label}"${marks.length ? ` (${marks.join(", ")})` : ""}`;
}

function questionWords(question: CardNoteQuestion): string {
  const head = `${question.name} (${question.kind}${question.label ? `, "${question.label}"` : ""}${question.required ? ", required" : ""})`;
  const options = question.options.map(
    (option) =>
      `${option.value}${option.label && option.label !== option.value ? ` "${option.label}"` : ""}${option.recommended ? " (recommended)" : ""}`,
  );
  if (question.writeIn) options.push("a Something else row");
  const offered = options.length ? `: ${options.join(", ")}` : "";
  if (question.picked === undefined && question.written === undefined) return head + offered;
  const picked = question.picked ?? [];
  if (!CHOICE_KINDS.has(question.kind)) return `${head}${offered}; now "${picked.join(" ")}"`;
  const now = [
    ...picked,
    ...(question.written !== undefined ? [`Something else "${question.written}"`] : []),
  ];
  return `${head}${offered}; picked ${now.length ? now.join(", ") : "nothing"}`;
}

const SECTION_KIND_WORDS: Readonly<Record<CardSectionKind, string>> = {
  heading: "heading",
  fold: "folded section",
  question: "question",
  figure: "figure",
};

/** One line of a card note given by section: the section's handle, kind and name and the words under it. */
export function sectionLine(
  words: string,
  section?: { handle: string; kind: CardSectionKind; name: string; first: boolean },
): string {
  if (!section) return words;
  const head = section.first
    ? `${section.handle} ${SECTION_KIND_WORDS[section.kind]} "${section.name}"`
    : `${section.handle} goes on`;
  return words ? `${head}: ${words}` : head;
}

/**
 * The card in front as the voice reads it: its title, version, words,
 * buttons by id and words, its questions with their options and what is
 * picked now, and the words in its reply field. The version changes whenever
 * the card's author revises it; `goesOn` says the words are only the card's
 * first words.
 */
export function cardNoteText(card: {
  title: string;
  /** Its handle on the cards list. */
  handle?: string;
  version?: string;
  words: string;
  buttons: readonly CardNoteButton[];
  questions: readonly CardNoteQuestion[];
  reply?: string;
  goesOn?: boolean;
}): string {
  const words = card.goesOn ? `${card.words} ${CARD_GOES_ON}`.trimStart() : card.words;
  const buttons = card.buttons.length
    ? ` Buttons: ${card.buttons.map(buttonWords).join("; ")}.`
    : " No buttons.";
  const questions = card.questions.length
    ? ` Questions: ${card.questions.map(questionWords).join("; ")}.`
    : "";
  const reply = card.reply ? ` Its reply field holds: "${card.reply}".` : "";
  return `Title: "${card.title}".${card.handle ? ` Handle: ${card.handle}.` : ""}${card.version ? ` Version: ${card.version}.` : ""} ${words}${buttons}${questions}${reply}`;
}

/**
 * How every voice hears the card a call opens on, in its instructions or as a
 * note. Told as a call opened that the card "changed", GPT-Live took that card
 * for one it had just shown, answered "Show me the next important card" with
 * "Here it is" and the card already in front, and started no work. These words
 * say the card was already there and nothing was shown yet, as a session's
 * first context should, and point another card at looking up: told only that
 * it knew no other card, GPT-Live said there was no next card and still
 * started no work.
 */
const OPENING_CARD =
  "The card the captain had in front as the call began; nothing has been shown on this call yet, and any other card needs looking up";

/**
 * Says, for each card a session is given, whether it is the card its call
 * opened on, which only the first card of a call's first session is. A session
 * opened partway through the call has its card in its instructions already.
 */
export function openingCard(carried: boolean): () => boolean {
  let first = !carried;
  return () => {
    const opening = first;
    first = false;
    return opening;
  };
}

/** The call's instructions with the card in front after them, then the cards list, each replacing any earlier one. */
export function cardInstructions(
  instructions: string,
  note: string | undefined,
  opening = false,
  cards?: string,
): string {
  const list = cards ? `\n\n${cards}` : "";
  if (!note) return `${instructions}\n\nNo card is in front of the captain right now.${list}`;
  return opening
    ? `${instructions}\n\n${OPENING_CARD}:\n${note}${list}`
    : `${instructions}\n\nThe card in front of the captain right now (it replaces any earlier one):\n${note}${list}`;
}

/**
 * The card in front as a silent note in the conversation, for a voice that
 * reads one without answering, with the cards list when it changed.
 */
export function silentCardNote(note: string | undefined, opening = false, cards?: string): string {
  const list = cards ? ` ${cards}` : "";
  if (!note) return `[No card is in front of the captain now. Do not reply to this note.]${list}`;
  return opening
    ? `[${OPENING_CARD}. Do not reply to this note.] ${note}${list}`
    : `[The card in front of the captain changed; this replaces any earlier one. Do not reply to this note.] ${note}${list}`;
}

/** One card a call's voice can bring up, as the cards list names it (docs/live-voice/cards-list.md). */
export type CardsListEntry = {
  handle: string;
  title: string;
  /** Its task's title, when it says something the card's title does not. */
  task?: string;
  key?: string;
  /** Where it is: on the stack, put aside, waiting and for what, or the handle of the automation card drawing it. */
  place:
    | "on_stack"
    | "aside"
    | "waiting-merge"
    | "waiting-turn"
    | "waiting-answer"
    | { inside: string };
};

const LIST_PLACE_WORDS = {
  on_stack: "on the stack",
  aside: "put aside",
  "waiting-merge": "off the stack until its change merges",
  "waiting-turn": "off the stack until a turn ends",
  "waiting-answer": "off the stack until its author answers",
} as const;

/** What the cards list says of a card after its handle, which a go-to quotes from. */
export function cardsListLine(card: CardsListEntry): string {
  const place =
    typeof card.place === "string"
      ? LIST_PLACE_WORDS[card.place]
      : `a row inside ${card.place.inside}, which comes forward with it`;
  const about = [
    ...(card.task ? [`task "${card.task}"`] : []),
    ...(card.key ? [card.key] : []),
    place,
  ].join("; ");
  return `"${card.title}" (${about})`;
}

/**
 * The cards a call's voice can bring up, each by a handle that names the
 * same card for the whole call, so a go-to names a card and never words for
 * the app to match. Every open card and every row of an automation card is
 * on it; a closed card is not.
 */
export function cardsListText(cards: readonly CardsListEntry[]): string {
  if (cards.length === 0) return "Cards list: no card is open.";
  const lines = cards.map((card) => `${card.handle} ${cardsListLine(card)}`);
  return `Cards list (the open cards the captain can bring up; a handle names the same card for the whole call, and is never said aloud):\n${lines.join("\n")}`;
}

/**
 * The call's instructions with what was said so far, for a session that
 * opened partway through the call with nothing of it kept by the provider.
 */
export function retoldInstructions(instructions: string, said: readonly Said[]): string {
  if (said.length === 0) return instructions;
  const lines = said.map((turn) => `${turn.role === "USER" ? "Captain" : "You"}: ${turn.text}`);
  return `${instructions}\n\nThis call has been going on. What you and the captain said so far, oldest first (carry on from it; never mention reconnecting):\n${lines.join("\n")}`;
}
