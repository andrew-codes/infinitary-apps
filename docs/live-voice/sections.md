# Showing a section of the card in front

A person on a call from a desktop window can ask to see a part of the card in front, such as "show me the storage format for the markers", and the card goes there.
The same move runs from command search as Go to a section in this card (`docs/keyboard.md`, "Command search").

## What a section is

`cardSections` (`src/shared/cardBodySections.ts`) lists a card body's sections in reading order:
each heading,
each folded section by its summary,
each question by its legend and each figure by its caption,
or its label when it has none.
A section without words of its own is none, and neither is anything hidden or inside a drawing.
A heading's section runs to the next heading of its level or a higher one,
or to the end of what holds it,
with the folds,
questions and figures on the way;
every other section is what its element holds.
A section is named by its kind, its name, and which it is among how many of that kind and name (`CardSection`, `src/shared/cardSectionName.ts`).
Names are compared without spaces, since a browser and a parser place the space between a name's parts differently.
The card's page reads its own sections by the same rules and the same lists of elements (`FRAME_SECTION_SCRIPT`).

## What the voice is told

A window that brings sections into view lists `call-voice-sections`.
Its call opens with `SECTION_CALL_SETUP`, whose `press` tool has the move `cards.show-section` with `section` and an optional `words`.
Its card note gives the card by section: each one's handle, kind and name with the words under it, up to `SECTIONED_NOTE_CHARS`.
Past that length the words stop at a sentence or a word, and the later sections are named without their words.
The served words (`SECTION_INSTRUCTIONS`) tell the voice to pick the section the person means,
to press its handle and never say it aloud,
to ask which when two fit,
and to move the screen only when the person asks to see,
show or go to something:
a question a section answers is answered from the note and moves nothing.

A phone, an older window and GPT-Live, which calls no tool, keep the note of `CARD_NOTE_CHARS` without handles, and their voice never hears of the move.

## The handles

A handle, `s1`, `s2` and on, names one section of one card at one version for the whole call (`CallSectionHandles`, `src/core/call/callSections.ts`).
A revised card's sections get new handles, so one the voice read earlier never comes to name something else.
A handle the call never gave, one of another card, or one of an earlier version moves nothing, and the voice hears why (`SECTION_REFUSALS`).

## The move

`Calls` sends the window the card's id, its version and the section, never the handle.
`showCardSection` (`src/renderer/src/cards/cardSection.ts`) runs it only while that card at that version is in front, and checks again after each answer it waits on.
The page opens the section and every closed fold holding it, and answers where it sits; a page that draws another number of that kind and name than was read opens nothing.
A section the page's own styles hide moves nothing either: the folds opened to reach it close again.
In the list view with the list at rest, the lit row's card, which the voice and Go to a section read, opens in front of it once its page has found the section, so a refused move leaves the list there.
The card then scrolls until the section stands at the top of what is read of it.

With `words`, the window matches the phrase in the words the page hands out, as Find does, and lights its first match inside that section alone.
The phrase itself never reaches the page.
When the section is taller than the card's sight, the card scrolls on as far as the lit phrase needs.
The light goes with the next key, scroll or move, or as Find opens, whose matches take its place.
A phrase the section does not hold lights nothing: the section still shows from its top, and the voice hears that the words were not found there.

The card overlay runs no section move, and the voice hears so.

## What is checked

`voiceShowSection.bounded.test.ts` presses every handle over every pair of bodies of up to two sections,
on the version the voice was told and on a newer one,
on that card and another,
and checks that the call sends the window only the section the handle named or nothing with the reason.
`tests/browser/card-sections.test.ts` asks a real card page for each kind of section,
with words it holds and words it does not,
and as read on another version,
from the stack and from the resting list,
and checks that only that section comes to the top,
only its own words are lit,
and otherwise nothing opens,
scrolls or is lit.
