/**
 * The words of the wakes a crewmate hears that `captainWakes.ts` words, and of
 * a card choice either lane hears: the choice, a closed card, a reply, a line
 * from its tab and its browser (INF-2625's plan, the wakes row;
 * `tests/helpers/wakeWords.ts` says why), byte for byte.
 */

import {
  type CrewmateCaptainWakeKind,
  pinWakeWords,
  type WordsCases,
} from "../../../tests/helpers/wakeWords";

const CASES: WordsCases<CrewmateCaptainWakeKind> = {
  "card-choice": [
    {
      name: "the captain's choice to the first mate, with a value and answers",
      wake: {
        facts: {
          kind: "card-choice",
          to: "firstmate",
          card: { title: "Restructure 39 files", id: "card-plan", taskId: "bc46286c" },
          source: "chrome",
          choice: {
            id: "approve",
            label: "Approve and build",
            value: '{"lanes":2}',
            answers: [
              {
                name: "direction",
                values: ["owners"],
                labels: ["Split along owners and delete as it goes"],
                changed: true,
              },
            ],
          },
        },
      },
      words:
        '[user]\nApprove and build\nChoice on card "Restructure 39 files" (card-plan) on task bc46286c.\nCard action value (JSON): {"lanes":2}\nThe user\'s answers to the card\'s questions:\n- direction: "Split along owners and delete as it goes" (owners), changed',
    },
    {
      name: "a script's choice to the first mate",
      wake: {
        facts: {
          kind: "card-choice",
          to: "firstmate",
          card: { title: "Restructure 39 files" },
          source: "frame",
          choice: {
            id: "approve",
            label: "Approve and build",
            answers: [{ name: "scope", values: ["all"], changed: false }],
          },
        },
      },
      words:
        '[fm-op] a script chose "Approve and build" (approve) on card "Restructure 39 files".\nThe script submitted answers to the card\'s questions:\n- scope: "all", as proposed',
    },
    {
      name: "the captain's choice to a crewmate",
      wake: {
        facts: {
          kind: "card-choice",
          to: "crewmate",
          card: { title: "Guardrails ready", id: "card-a" },
          choice: { id: "keep", label: "Keep going" },
        },
      },
      words: 'Card "Guardrails ready": the user chose "Keep going" (keep).',
    },
    {
      name: "the captain's choice while another card keeps the task open (outside #1940)",
      wake: {
        facts: {
          kind: "card-choice",
          to: "crewmate",
          card: { title: "Split the repository", id: "card-a" },
          choice: { id: "split", label: "Split it" },
          stillAsks: { id: "card-p", title: "Make the repository private?" },
        },
      },
      words:
        'Card "Split the repository": the user chose "Split it" (split). The first mate has this choice and starts what it asks for. Your task stays open, since its card "Make the repository private?" (card-p) still asks the user. If this settled that question too, withdraw it with infinitary-card-axi close when it is your card or draws your ask; otherwise leave it up. When nothing on this task asks the user any more, infinitary-task-axi report with finished true.',
    },
    {
      name: "a script's choice to a crewmate",
      wake: {
        facts: {
          kind: "card-choice",
          to: "crewmate",
          card: { title: "Guardrails ready", id: "card-a" },
          source: "frame",
          choice: { id: "keep", label: "Keep going", value: '"fast"' },
        },
      },
      words:
        'Card "Guardrails ready": a script chose "Keep going" (keep).\nCard action value (JSON): "fast"',
    },
    {
      name: "an open-browser choice whose browser had stopped",
      wake: {
        facts: {
          kind: "card-choice",
          to: "crewmate",
          card: { title: "Sign in to the store", id: "card-b" },
          choice: { id: "open", label: "Open browser and sign in" },
          browserGone: "stopped",
        },
      },
      words:
        'The captain chose to open your browser from your card "Sign in to the store", but the browser that card named had stopped, so the captain got no page and nothing the card asked for was done there. Nothing from that browser was kept, and any browser you have now is a newer one. If you still need the captain on the page, open the site again with `infinitary-browser-axi open <url>` and ask again on a new card with browser_handoff. If the card was about something whose outcome is unknown, such as a payment the site never confirmed, it still is: never submit, reload or resend it, and check where the site lists it, such as its bookings, before you ask. Until the seller or its payment service shows the result, say plainly you do not know whether it went through: a missing booking or charge proves nothing, so never guess either way or suggest trying again.',
    },
    {
      name: "an open-browser choice whose browser ended at quit",
      wake: {
        facts: {
          kind: "card-choice",
          to: "crewmate",
          card: { title: "Sign in to the store", id: "card-b" },
          source: "frame",
          choice: {
            id: "open",
            label: "Open browser and sign in",
            answers: [{ name: "site", values: ["store"], changed: false }],
          },
          browserGone: "quit",
        },
      },
      words:
        'The captain chose to open your browser from your card "Sign in to the store", but the browser that card named stopped when Infinitary quit, so the captain got no page and nothing the card asked for was done there. Nothing from that browser was kept, and any browser you have now is a newer one. If you still need the captain on the page, open the site again with `infinitary-browser-axi open <url>` and ask again on a new card with browser_handoff. If the card was about something whose outcome is unknown, such as a payment the site never confirmed, it still is: never submit, reload or resend it, and check where the site lists it, such as its bookings, before you ask. Until the seller or its payment service shows the result, say plainly you do not know whether it went through: a missing booking or charge proves nothing, so never guess either way or suggest trying again.\nThe script submitted answers to the card\'s questions:\n- site: "store", as proposed',
    },
  ],
  "card-closed": [
    {
      name: "as a duplicate",
      wake: {
        facts: {
          kind: "card-closed",
          card: { id: "card-b", title: "Guardrails ready" },
          duplicateOf: { id: "card-a", title: "Guardrails are ready" },
        },
      },
      words:
        'The captain closed your card "Guardrails ready" (card-b) as a duplicate of "Guardrails are ready" (card-a), without choosing.',
    },
    {
      name: "a note's Got it",
      wake: {
        facts: {
          kind: "card-closed",
          card: { id: "card-n", title: "Coverage measured" },
          read: true,
        },
      },
      words:
        'The captain pressed Got it on your note "Coverage measured" (card-n). Got it on an ordinary note acknowledges it, not task completion. After Got it, infinitary-task-axi report finished if nothing remains. Aside is not acknowledgement; a marked saved answer waits for Done.',
    },
    {
      name: "Done on its answer while another card keeps the task open (outside #1940)",
      wake: {
        facts: {
          kind: "card-closed",
          card: { id: "card-a", title: "How the split went" },
          done: { stillAsks: { id: "card-p", title: "Make the repository private?" } },
        },
      },
      words:
        'The captain pressed Done on your answer "How the split went" (card-a). Your task stays open, since its card "Make the repository private?" (card-p) still asks the user. If this settled that question too, withdraw it with infinitary-card-axi close when it is your card or draws your ask; otherwise leave it up. When nothing on this task asks the user any more, infinitary-task-axi report with finished true.',
    },
    {
      name: "put aside",
      wake: { facts: { kind: "card-closed", card: { id: "card-n", title: "Coverage measured" } } },
      words: 'The captain closed your card "Coverage measured" (card-n) without choosing.',
    },
  ],
  "thread-reply": [
    {
      name: "a reply naming its message, with answers",
      wake: {
        facts: {
          kind: "thread-reply",
          card: { id: "card-a", title: "Guardrails ready", messageId: 412, lifecycle: "lc-3" },
          words: "Also pin the saved rows.",
          answers: [{ name: "scope", values: ["all"], labels: ["Every kind"], changed: true }],
        },
      },
      words:
        "The captain replied in the thread on your card. Do the work their words need first, then answer at once, before unrelated work: always give one short answer in the thread, one to three sentences, whether or not the card changes, with infinitary-card-axi reply(card_id, text) - prose only - and, when their words change what the card should say, also revise it with infinitary-card-axi emit under the same id (pass the answer as its reply parameter to do both in one call, saying what you changed and under which heading; every revision while you answer needs its own). Your answer names their message in answers_message, by its number below; until a line does, the card keeps showing them the version they replied under. Then report. Their reply keeps your card on their screen beside its thread, and the thread shows what you are doing as you work; never acknowledge their words or announce a plan: they read your answer. When the work will take more than a few minutes, first post one line with infinitary-card-axi reply and interim true saying what you are doing; it keeps their reply waiting for your answer. On your merge card, when their words change the work, post that one interim line, then answer with the revised card once the checks on the version you pushed pass: the app keeps the card from them until then, and a question the rework raises goes on a card of its own. On your answering card of an answer task, when their words, however put, say they are finished with your answer and ask, correct or approve nothing, answer naming answers_message with signs_off true: it closes the card as read and the task as answered, and nothing more is owed. Thanks or an acknowledgement that they read it, alone, ends nothing: answer it in the thread with no mark, leave the card and its choices up, and relay it to no one as an ending. On your decision, when their words decide what it asks, however put, answer naming answers_message with settles: what they decided, in a few words. Its choices go and their message stays its answer; with continues, go on with the work they decided; without it, an answer task closes as answered and the first mate hears their words and your line, so put your answer in that line. The host refuses settles on a card only their click answers (a merge, settle, write or host action, browser hand-off, allows or validation_request); there its choices stay for their click, so answer in the thread without settles. When their words ask to see your card later, however put (in a couple of hours, tomorrow morning, once another task closes, when they say), answer naming answers_message with puts_off: that moment, in an action's until shape. The card leaves Waiting on you and the same card comes back then with its choices. A check_back hides no card and the card waits on them while it is up, so never promise to raise it again yourself; the host refuses puts_off on another's card or the app's own step, so there answer in the thread and leave the card up. When their words ask to continue this same work on another model, named or described, report them verbatim with needs_firstmate naming this card's id and leave the card up: a model switch keeps the task's cards and their unsent picks. Putting the change in, discarding it, a fresh try after they reject the result, or unrelated work is not yours: close your card with infinitary-card-axi close and report the captain's words verbatim with needs_firstmate naming this card's id, so the first mate runs it. When their words pass one of the app's holds or tell you to go on without asking them, report them verbatim with needs_firstmate naming this card's id, so the first mate records them as their standing override; carry on with what their words already allow.\nCard \"Guardrails ready\" (card-a). This is the captain's message 412 in lifecycle lc-3; a line on this card answers it only when it names it in answers_message.\nThe captain's words, verbatim:\n\u2064Also pin the saved rows.\u2064\nCurrent settings (context, not permission):\n- scope: \"Every kind\" (all), changed",
    },
    {
      name: "a message with no lifecycle",
      wake: {
        facts: {
          kind: "thread-reply",
          card: { id: "card-a", title: "Guardrails ready", messageId: 413 },
          words: "Thanks.",
        },
      },
      words:
        "The captain replied in the thread on your card. Do the work their words need first, then answer at once, before unrelated work: always give one short answer in the thread, one to three sentences, whether or not the card changes, with infinitary-card-axi reply(card_id, text) - prose only - and, when their words change what the card should say, also revise it with infinitary-card-axi emit under the same id (pass the answer as its reply parameter to do both in one call, saying what you changed and under which heading; every revision while you answer needs its own). Your answer names their message in answers_message, by its number below; until a line does, the card keeps showing them the version they replied under. Then report. Their reply keeps your card on their screen beside its thread, and the thread shows what you are doing as you work; never acknowledge their words or announce a plan: they read your answer. When the work will take more than a few minutes, first post one line with infinitary-card-axi reply and interim true saying what you are doing; it keeps their reply waiting for your answer. On your merge card, when their words change the work, post that one interim line, then answer with the revised card once the checks on the version you pushed pass: the app keeps the card from them until then, and a question the rework raises goes on a card of its own. On your answering card of an answer task, when their words, however put, say they are finished with your answer and ask, correct or approve nothing, answer naming answers_message with signs_off true: it closes the card as read and the task as answered, and nothing more is owed. Thanks or an acknowledgement that they read it, alone, ends nothing: answer it in the thread with no mark, leave the card and its choices up, and relay it to no one as an ending. On your decision, when their words decide what it asks, however put, answer naming answers_message with settles: what they decided, in a few words. Its choices go and their message stays its answer; with continues, go on with the work they decided; without it, an answer task closes as answered and the first mate hears their words and your line, so put your answer in that line. The host refuses settles on a card only their click answers (a merge, settle, write or host action, browser hand-off, allows or validation_request); there its choices stay for their click, so answer in the thread without settles. When their words ask to see your card later, however put (in a couple of hours, tomorrow morning, once another task closes, when they say), answer naming answers_message with puts_off: that moment, in an action's until shape. The card leaves Waiting on you and the same card comes back then with its choices. A check_back hides no card and the card waits on them while it is up, so never promise to raise it again yourself; the host refuses puts_off on another's card or the app's own step, so there answer in the thread and leave the card up. When their words ask to continue this same work on another model, named or described, report them verbatim with needs_firstmate naming this card's id and leave the card up: a model switch keeps the task's cards and their unsent picks. Putting the change in, discarding it, a fresh try after they reject the result, or unrelated work is not yours: close your card with infinitary-card-axi close and report the captain's words verbatim with needs_firstmate naming this card's id, so the first mate runs it. When their words pass one of the app's holds or tell you to go on without asking them, report them verbatim with needs_firstmate naming this card's id, so the first mate records them as their standing override; carry on with what their words already allow.\nCard \"Guardrails ready\" (card-a). This is the captain's message 413; a line on this card answers it only when it names it in answers_message.\nThe captain's words, verbatim:\n\u2064Thanks.\u2064",
    },
    {
      name: "an older row",
      wake: {
        facts: {
          kind: "thread-reply",
          card: { id: "card-a", title: "Guardrails ready" },
          words: "Go ahead.",
        },
      },
      words:
        "The captain replied in the thread on your card. Do the work their words need first, then answer at once, before unrelated work: always give one short answer in the thread, one to three sentences, whether or not the card changes, with infinitary-card-axi reply(card_id, text) - prose only - and, when their words change what the card should say, also revise it with infinitary-card-axi emit under the same id (pass the answer as its reply parameter to do both in one call, saying what you changed and under which heading; every revision while you answer needs its own). Your answer names their message in answers_message, by its number below; until a line does, the card keeps showing them the version they replied under. Then report. Their reply keeps your card on their screen beside its thread, and the thread shows what you are doing as you work; never acknowledge their words or announce a plan: they read your answer. When the work will take more than a few minutes, first post one line with infinitary-card-axi reply and interim true saying what you are doing; it keeps their reply waiting for your answer. On your merge card, when their words change the work, post that one interim line, then answer with the revised card once the checks on the version you pushed pass: the app keeps the card from them until then, and a question the rework raises goes on a card of its own. On your answering card of an answer task, when their words, however put, say they are finished with your answer and ask, correct or approve nothing, answer naming answers_message with signs_off true: it closes the card as read and the task as answered, and nothing more is owed. Thanks or an acknowledgement that they read it, alone, ends nothing: answer it in the thread with no mark, leave the card and its choices up, and relay it to no one as an ending. On your decision, when their words decide what it asks, however put, answer naming answers_message with settles: what they decided, in a few words. Its choices go and their message stays its answer; with continues, go on with the work they decided; without it, an answer task closes as answered and the first mate hears their words and your line, so put your answer in that line. The host refuses settles on a card only their click answers (a merge, settle, write or host action, browser hand-off, allows or validation_request); there its choices stay for their click, so answer in the thread without settles. When their words ask to see your card later, however put (in a couple of hours, tomorrow morning, once another task closes, when they say), answer naming answers_message with puts_off: that moment, in an action's until shape. The card leaves Waiting on you and the same card comes back then with its choices. A check_back hides no card and the card waits on them while it is up, so never promise to raise it again yourself; the host refuses puts_off on another's card or the app's own step, so there answer in the thread and leave the card up. When their words ask to continue this same work on another model, named or described, report them verbatim with needs_firstmate naming this card's id and leave the card up: a model switch keeps the task's cards and their unsent picks. Putting the change in, discarding it, a fresh try after they reject the result, or unrelated work is not yours: close your card with infinitary-card-axi close and report the captain's words verbatim with needs_firstmate naming this card's id, so the first mate runs it. When their words pass one of the app's holds or tell you to go on without asking them, report them verbatim with needs_firstmate naming this card's id, so the first mate records them as their standing override; carry on with what their words already allow.\nCard \"Guardrails ready\" (card-a).\nThe captain's words, verbatim:\n\u2064Go ahead.\u2064",
    },
    {
      name: "while the captain holds the card's browser",
      wake: {
        facts: {
          kind: "thread-reply",
          card: { id: "card-a", title: "Sign in to store.example.com", messageId: 414 },
          words: "Which email should I use?",
          browserHeld: true,
        },
      },
      words:
        "The captain replied in the thread on your card. Do the work their words need first, then answer at once, before unrelated work: always give one short answer in the thread, one to three sentences, whether or not the card changes, with infinitary-card-axi reply(card_id, text) - prose only - and, when their words change what the card should say, also revise it with infinitary-card-axi emit under the same id (pass the answer as its reply parameter to do both in one call, saying what you changed and under which heading; every revision while you answer needs its own). Your answer names their message in answers_message, by its number below; until a line does, the card keeps showing them the version they replied under. Then report. Their reply keeps your card on their screen beside its thread, and the thread shows what you are doing as you work; never acknowledge their words or announce a plan: they read your answer. When the work will take more than a few minutes, first post one line with infinitary-card-axi reply and interim true saying what you are doing; it keeps their reply waiting for your answer. On your merge card, when their words change the work, post that one interim line, then answer with the revised card once the checks on the version you pushed pass: the app keeps the card from them until then, and a question the rework raises goes on a card of its own. On your answering card of an answer task, when their words, however put, say they are finished with your answer and ask, correct or approve nothing, answer naming answers_message with signs_off true: it closes the card as read and the task as answered, and nothing more is owed. Thanks or an acknowledgement that they read it, alone, ends nothing: answer it in the thread with no mark, leave the card and its choices up, and relay it to no one as an ending. On your decision, when their words decide what it asks, however put, answer naming answers_message with settles: what they decided, in a few words. Its choices go and their message stays its answer; with continues, go on with the work they decided; without it, an answer task closes as answered and the first mate hears their words and your line, so put your answer in that line. The host refuses settles on a card only their click answers (a merge, settle, write or host action, browser hand-off, allows or validation_request); there its choices stay for their click, so answer in the thread without settles. When their words ask to see your card later, however put (in a couple of hours, tomorrow morning, once another task closes, when they say), answer naming answers_message with puts_off: that moment, in an action's until shape. The card leaves Waiting on you and the same card comes back then with its choices. A check_back hides no card and the card waits on them while it is up, so never promise to raise it again yourself; the host refuses puts_off on another's card or the app's own step, so there answer in the thread and leave the card up. When their words ask to continue this same work on another model, named or described, report them verbatim with needs_firstmate naming this card's id and leave the card up: a model switch keeps the task's cards and their unsent picks. Putting the change in, discarding it, a fresh try after they reject the result, or unrelated work is not yours: close your card with infinitary-card-axi close and report the captain's words verbatim with needs_firstmate naming this card's id, so the first mate runs it. When their words pass one of the app's holds or tell you to go on without asking them, report them verbatim with needs_firstmate naming this card's id, so the first mate records them as their standing override; carry on with what their words already allow.\nThe captain has control of your browser and wrote this from beside its page, where your card stays docked. You cannot see the page or use the browser until they return control: answer from what you know, and revise the card under the same id when the steps or values on it should change.\nCard \"Sign in to store.example.com\" (card-a). This is the captain's message 414; a line on this card answers it only when it names it in answers_message.\nThe captain's words, verbatim:\n\u2064Which email should I use?\u2064",
    },
    {
      name: "under a card that had already ended",
      wake: {
        facts: {
          kind: "thread-reply",
          card: { id: "card-a", title: "Sign in to store.example.com", messageId: 415 },
          words: "Why is the spinner still turning?",
          ended: true,
        },
      },
      words:
        "The captain replied in the thread on your card. Do the work their words need first, then answer at once, before unrelated work: always give one short answer in the thread, one to three sentences, whether or not the card changes, with infinitary-card-axi reply(card_id, text) - prose only - and, when their words change what the card should say, also revise it with infinitary-card-axi emit under the same id (pass the answer as its reply parameter to do both in one call, saying what you changed and under which heading; every revision while you answer needs its own). Your answer names their message in answers_message, by its number below; until a line does, the card keeps showing them the version they replied under. Then report. Their reply keeps your card on their screen beside its thread, and the thread shows what you are doing as you work; never acknowledge their words or announce a plan: they read your answer. When the work will take more than a few minutes, first post one line with infinitary-card-axi reply and interim true saying what you are doing; it keeps their reply waiting for your answer. On your merge card, when their words change the work, post that one interim line, then answer with the revised card once the checks on the version you pushed pass: the app keeps the card from them until then, and a question the rework raises goes on a card of its own. On your answering card of an answer task, when their words, however put, say they are finished with your answer and ask, correct or approve nothing, answer naming answers_message with signs_off true: it closes the card as read and the task as answered, and nothing more is owed. Thanks or an acknowledgement that they read it, alone, ends nothing: answer it in the thread with no mark, leave the card and its choices up, and relay it to no one as an ending. On your decision, when their words decide what it asks, however put, answer naming answers_message with settles: what they decided, in a few words. Its choices go and their message stays its answer; with continues, go on with the work they decided; without it, an answer task closes as answered and the first mate hears their words and your line, so put your answer in that line. The host refuses settles on a card only their click answers (a merge, settle, write or host action, browser hand-off, allows or validation_request); there its choices stay for their click, so answer in the thread without settles. When their words ask to see your card later, however put (in a couple of hours, tomorrow morning, once another task closes, when they say), answer naming answers_message with puts_off: that moment, in an action's until shape. The card leaves Waiting on you and the same card comes back then with its choices. A check_back hides no card and the card waits on them while it is up, so never promise to raise it again yourself; the host refuses puts_off on another's card or the app's own step, so there answer in the thread and leave the card up. When their words ask to continue this same work on another model, named or described, report them verbatim with needs_firstmate naming this card's id and leave the card up: a model switch keeps the task's cards and their unsent picks. Putting the change in, discarding it, a fresh try after they reject the result, or unrelated work is not yours: close your card with infinitary-card-axi close and report the captain's words verbatim with needs_firstmate naming this card's id, so the first mate runs it. When their words pass one of the app's holds or tell you to go on without asking them, report them verbatim with needs_firstmate naming this card's id, so the first mate records them as their standing override; carry on with what their words already allow.\nThis card had already ended when the captain wrote, so it takes no revision, and infinitary-card-axi emit under its id would show it to them again. Answer in its thread with infinitary-card-axi reply on this card_id naming answers_message 415: the line answers them, dated after the card ended. Anything new they must decide goes on a new card of its own.\nCard \"Sign in to store.example.com\" (card-a). This is the captain's message 415; a line on this card answers it only when it names it in answers_message.\nThe captain's words, verbatim:\n\u2064Why is the spinner still turning?\u2064",
    },
  ],
  "crewmate-tab-line": [
    {
      name: "its one wording",
      wake: { facts: { kind: "crewmate-tab-line", words: "Skip the iOS part." } },
      words:
        "The captain typed this to you in your task's Crewmate tab, where they read your session as you work.\nTreat it as their direct guidance: do what their words need, and answer through your work and your next report, never with an acknowledgement or a card about having read it.\nPutting the change in, discarding it, continuing on another model, a fresh try after they reject the result, or unrelated work is not yours: report the captain's words verbatim with needs_firstmate, so the first mate runs it.\nWhen their words pass one of the app's holds or tell you to go on without asking them, report them verbatim with needs_firstmate naming the Crewmate tab, so the first mate records them as their standing override; carry on with what their words already allow.\nThe captain's words, verbatim:\n\u2064Skip the iOS part.\u2064",
    },
  ],
  "browser-returned": [
    {
      name: "after a sign-in, with what comes next",
      wake: {
        facts: {
          kind: "browser-returned",
          site: "store.example.com",
          after: "Add the order to the basket.",
        },
      },
      words:
        "The captain returned control of this task's browser, on store.example.com. Your earlier refs are gone: run `infinitary-browser-axi` for a fresh look at the page as it is now, including anything the captain signed in to, and check what changed before you carry on. You said that next you would: Add the order to the basket. If you asked the captain to pay or submit something, read what the page says happened and keep only the result, such as a reference. If the page does not confirm it - an error, a page still processing, no answer, or a browser that is gone - the outcome is unknown: never submit, reload or resend it; check where the site lists it, such as its bookings, and ask the captain on a card to check in the browser. Until the seller or its payment service shows the result, say plainly you do not know whether it went through: a missing booking or charge proves nothing, so never guess either way or suggest trying again. Returning control gives this task the signed-in site, not permission to buy, pay or submit anything that matters: ask on a card first. A browser outside the kept profile keeps nothing past its stop: what the captain signed in to there is gone once this browser stops. Tell the captain a sign-in stays only when your browser said it opened the site in the kept profile.",
    },
    {
      name: "with the kept sign-in",
      wake: {
        facts: {
          kind: "browser-returned",
          site: "store.example.com",
          after: "Read the order history",
          saved: true,
        },
      },
      words:
        "The captain let this task use the sign-in kept on this computer for store.example.com, and your browser is yours again: its page opened with that sign-in. Your earlier refs are gone: run `infinitary-browser-axi` for a fresh look at the page as it is now, and check that it is signed in before you carry on. You said that next you would: Read the order history. If the site still asks for a sign-in, the kept one has ended: ask the captain again on a card with browser_handoff carrying saved_failed true and browser_sign_in true, so the next card leads with the captain signing in. A kept sign-in gives this task the signed-in site, not permission to buy, pay or submit anything that matters: ask on a card first.",
    },
    {
      name: "with a kept sign-in offered on its shared sign-in page (INF-10718 finding 3)",
      wake: {
        facts: {
          kind: "browser-returned",
          site: "accounts.example.com",
          after: "Read the order history",
          saved: true,
          kept: "store.example.com",
        },
      },
      words:
        "The captain let this task use the sign-in kept on this computer for store.example.com, and your browser is yours again: its page at accounts.example.com opened with that sign-in. Your earlier refs are gone: run `infinitary-browser-axi` for a fresh look at the page as it is now, and check that it is signed in before you carry on. You said that next you would: Read the order history. If the site still asks for a sign-in, the kept one has ended: ask the captain again on a card with browser_handoff carrying saved_failed true and browser_sign_in true, so the next card leads with the captain signing in. A kept sign-in gives this task the signed-in site, not permission to buy, pay or submit anything that matters: ask on a card first.",
    },
    {
      name: "with words the captain left beside the page",
      wake: {
        facts: {
          kind: "browser-returned",
          site: "store.example.com",
          after: "Add the order to the basket.",
          words: "I chose Individual, but should this use my company?",
        },
      },
      words:
        "The captain returned control of this task's browser, on store.example.com. Your earlier refs are gone: run `infinitary-browser-axi` for a fresh look at the page as it is now, including anything the captain signed in to, and check what changed before you carry on. You said that next you would: Add the order to the basket. If you asked the captain to pay or submit something, read what the page says happened and keep only the result, such as a reference. If the page does not confirm it - an error, a page still processing, no answer, or a browser that is gone - the outcome is unknown: never submit, reload or resend it; check where the site lists it, such as its bookings, and ask the captain on a card to check in the browser. Until the seller or its payment service shows the result, say plainly you do not know whether it went through: a missing booking or charge proves nothing, so never guess either way or suggest trying again. Returning control gives this task the signed-in site, not permission to buy, pay or submit anything that matters: ask on a card first. A browser outside the kept profile keeps nothing past its stop: what the captain signed in to there is gone once this browser stops. Tell the captain a sign-in stays only when your browser said it opened the site in the kept profile.\nAs they returned control, the captain left you these words in your request card's reply field. Do what they need first, and answer them in your next card or report. Their words, verbatim:\nI chose Individual, but should this use my company?",
    },
  ],
  "browser-slot-free": [
    {
      name: "room came free while the task waited for it",
      wake: { facts: { kind: "browser-slot-free" } },
      words:
        "There is room again for a task browser on the computer that runs this task, for the browser your earlier `infinitary-browser-axi open <url>` was refused at the limit. If you still need it, run that same open again, with the address and every option you gave it, such as --start and --within; another task may take the room first, and then a refused open wakes you again at the next stop. If you no longer need it, carry on without it.",
    },
  ],
  "page-unanswered": [
    {
      name: "the captain waits at a page nothing answers at",
      wake: {
        facts: {
          kind: "page-unanswered",
          site: "localhost:5173",
          url: "http://localhost:5173/settings",
        },
      },
      words:
        "The captain opened your task's page in its browser at http://localhost:5173/settings and is waiting there, but nothing answers at localhost:5173: a connection to it was refused on the computer that runs this task, so the program that served it has stopped. If the captain should still see it, start it again, running it in the background so it outlives your command, and open http://localhost:5173/settings again with `infinitary-browser-axi open <url>`, or with `infinitary-browser-axi open <url> --start '<command>' --within <seconds>` so Infinitary starts it itself next time; the captain's view shows the page once it loads. You are told this once for this outage.",
    },
    {
      name: "the start the crewmate saved exited before anything answered",
      wake: {
        facts: {
          kind: "page-unanswered",
          site: "localhost:5173",
          url: "http://localhost:5173/settings",
          start: { command: "pnpm dev", exit: 1, log: "/tasks/t1/temp/page-start.log" },
        },
      },
      words:
        "The captain opened your task's page in its browser at http://localhost:5173/settings and is waiting there, but nothing answers at localhost:5173: a connection to it was refused on the computer that runs this task, so the program that served it has stopped. Infinitary ran the --start command you saved for it, `pnpm dev`, but it exited (code 1) before anything answered; its output is in /tasks/t1/temp/page-start.log. If the captain should still see it, start it again, running it in the background so it outlives your command, and open http://localhost:5173/settings again with `infinitary-browser-axi open <url>`, or with `infinitary-browser-axi open <url> --start '<command>' --within <seconds>` so Infinitary starts it itself next time; the captain's view shows the page once it loads. You are told this once for this outage.",
    },
    {
      name: "the start the crewmate saved ran out of time",
      wake: {
        facts: {
          kind: "page-unanswered",
          site: "localhost:5173",
          url: "http://localhost:5173/settings",
          start: { command: "pnpm dev", ranOut: true, log: "/tasks/t1/temp/page-start.log" },
        },
      },
      words:
        "The captain opened your task's page in its browser at http://localhost:5173/settings and is waiting there, but nothing answers at localhost:5173: a connection to it was refused on the computer that runs this task, so the program that served it has stopped. Infinitary ran the --start command you saved for it, `pnpm dev`, but nothing answered within the seconds you gave, so it stopped it; its output is in /tasks/t1/temp/page-start.log. If the captain should still see it, start it again, running it in the background so it outlives your command, and open http://localhost:5173/settings again with `infinitary-browser-axi open <url>`, or with `infinitary-browser-axi open <url> --start '<command>' --within <seconds>` so Infinitary starts it itself next time; the captain's view shows the page once it loads. You are told this once for this outage.",
    },
  ],
};

pinWakeWords("every wake a crewmate hears, byte for byte", CASES);
