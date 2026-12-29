# The cards list of a call

The voice picks the card a person asks for; no code matches their words to titles.
On a call that runs the voice's moves,
`Calls` gives the voice the cards it can bring up beside the card note,
through each voice's `setCard`,
as the call opens and whenever the list changes (`Calls.cardsChanged`);
an unchanged list is not told again.
GPT-Live, which calls no tool and so never presses a handle, gets no cards list: its `setCard` drops it.
OpenAI's approval screen still names the list, since one approval covers its source and GPT-Realtime gets it.
The list holds every open card and every row inside an automation card, read from the home's one place reader (`CardService.places`, through `homeCallCards`), each with:

- a handle, `c1`, `c2` and on, which names the same card for the whole call and never another, even once its card closed (`CallCardHandles`);
- its title, and its task's title when that differs;
- its task's key;
- where it stands: on the stack, put aside, off the stack until its change merges, a turn ends or its author answers, or a row inside another card's handle.

An ended card is left out.
The card note names the handle of the card in front.
The served words (`PRESS_INSTRUCTIONS`) tell the voice to pick the card the person means from the list by its title,
task,
key or place,
however loosely they word it,
and to press `cards.go-to` with its handle,
which it never says aloud.
When the words fit two or more cards about as well,
it moves nothing and asks which,
naming the two or three closest titles;
since titles often share most of their words,
the served words have it look down the whole list for a second card that fits as well before it goes to one.
With each `cards.go-to` it says which open cards the words fit, by their handles or, as Gemini 3.8 Live gives them, their whole titles (`fits`),
and gives the person's own words for the card (`asked`).
The call moves at once only when the card it names is the one card that fits and that card's own line on the list holds every one of those words (`weighGoTo`,
`src/core/call/callCards.ts`):
the served words alone left Gemini 4 Live opening the nearest card for asks that two cards or none fit.
The voice judges what the person meant and code reads only its answer,
and comparing words decides only whether the voice looks again, never which card was meant.
When two or more fit, the voice hears their titles and to ask which;
when none does, it hears the closest title and to say no open card fits;
a go-to that leaves `fits` out hears to look down the list and press again.
A go-to whose words the line lacks, or that gives none, moves nothing and hears the line, the words it lacks and the question whether the card is about the very thing the person named.
The next go-to to that card answers it in `same`: yes brings the card forward, anything else does not, and an answer given before that question counts for nothing.
So a loosely worded ask takes the voice one more press, and a voice that answers yes for the wrong card still moves it.
Words match whole, whatever their case, with letters and digits apart, since the Gemini voices write INF-15733 as INF15733.
Words the person was not heard saying take the second look too,
since Gemini 3.8 Live gave a card's title as theirs;
a provider that writes out nothing the person says leaves that unchecked,
and GPT-Realtime,
which writes a sentence out after it pressed,
takes the second look for nearly every go-to.
Rows of one automation card count as one, since that card comes forward for each.
When none fits, it moves nothing, says so and names the closest; a card not on the list is closed, so it calls `work` for it.
A window or phone whose connection lists `call-voice-card-ids` gets the card's id with its title; an older one gets the exact title alone and still finds the card by it.
`voiceGoTo.bounded.test.ts` runs every stack of three cards,
each absent,
on the stack,
put aside,
waiting three ways,
ended or a row,
after an opening list that gave the handles in another order,
and checks that a go-to pushes only the card the handle named,
or its row's automation card,
or pushes nothing and tells the voice why;
it also runs every answer the voice can give in `fits` on every such stack, and eight wordings of `asked` with each answer in `same`, before and after a look.

Go to a card names the card by its handle;
`Calls` takes the handle to the card's id,
or for a row to the automation card that draws it,
and pushes the move with that id (`cardId`) and the card's exact title (`goToCard`,
`src/core/call/callCards.ts`).
A handle the call never gave,
or one whose card has closed,
moves nothing:
the voice hears that no card on the list has it,
to pick one from the list,
and that a card not on the list is closed,
so it calls `work` for it (`GO_TO_REFUSALS`,
`liveVoiceCall.ts`).
The window finds the card by its id,
or by its whole title from a home that sends no id,
reads its place (`inf:cards:places`) and brings it forward wherever it stands instead of refusing:
a card put aside comes back through the minus's own request and one the project focus holds back is let through.
A card the window does not hold moves nothing, and the voice hears it is not among the cards on this screen.
