# The first mate knows its update channel and what is offered on it

An outside request (#679): on an alpha build, a person followed a guide that described something only an alpha had, and the first mate checked its installed version alone before answering.
The approved plan has the first mate say that a newer version may have what this one lacks.

What the first mate is now told:

- Its own computer's line in `computer_versions` adds `channel`, the update channel the copy follows, and `offered`, the newer version last found there, by its own update checker or by the window open beside it. `offered` is absent while none is known. A copy run from source carries neither.
- A new context section, `own_build_note`, says what the two fields mean, and that an ask for something this build does not offer, or one naming an Infinitary page, release or version, is answered from that version, its channel and any offered version, never as something Infinitary cannot do when only this build lacks it.
  The first reply names them even when a crewmate checks the rest: in a live run without those words, a first reply that handed a page off named the version and left out its channel.

Home: the `own_build_note` section (`OWN_BUILD_NOTE`, `src/core/orchestrator/contextComputerRules.ts`), beside the facts it explains.
The fixed context does not grow; the note and the two fields cost about 140 tokens in a conversation's first context, and go again only when they change or the conversation starts over.
No served sentence is removed or altered.
