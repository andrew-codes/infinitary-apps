# Speech a phone sends on a call

A phone sends each piece of speech, 100 ms long, without waiting for the home's answer to an earlier one.
It counts the pieces the home has not answered, and past a limit it drops new speech rather than have it heard late (`PhoneSpeechOnItsWay` in `PhoneCall.swift` and `PhoneCall.kt`, one rule in both):

- Up to 20 pieces, two seconds of speech, every piece leaves.
- Past those, up to 60 more leave while no answer comes.
- An answer to a piece the home heard on time brings the 60 back, and so does having fewer than 10 pieces left to answer.
- An answer to a piece the home heard late, with 20 or more still to answer, leaves only a few more, for a stall that ends to catch up in.
  They are as many as left past the 20 so far, at most 20, and never more than the 60 had left: 10 after 70 pieces, and none after 80.
  After them a new piece leaves only when fewer than 20 wait.

The home's answers are the phone's only word of what arrived, and the connection decides how soon they come.
A phone and home that both know `call-between-parts` pass them between the parts of a long board (`docs/connection.md`, "Pacing and liveness"), so they come within about one window.
From an older home they come behind whatever it is sending: a task board of a few megabytes holds them back for seconds while the home hears each piece on time.
So while no answer comes the phone cannot tell a stalled upload from a long board, and it keeps sending.
Speech is lost once either has lasted eight seconds with no answer.

Each answer says when the home heard its piece (`heardAt`, `src/shared/contract-changes/call-speech-heard-at.md`), which tells the two apart as soon as one comes.
The home's clock and the phone's share only their pace, so the phone takes the piece that was heard soonest as one heard on time, and a piece heard a second or more later than that as late.
An older home says nothing, and the phone then takes every answer that comes while 20 pieces still wait as one of a slow upload.

Speech needs an upload of about 43 KB a second.
A slower one can never carry every word, so the phone drops single pieces and the rest is heard a few seconds late: 20 pieces at the speed of the upload, 2.9 s at 30 KB a second and 4.4 s at 20.

What the phone's system has taken to send is no measure of this.
A connection through Tailscale in the app takes about a megabyte, over 20 s of speech, before a send waits.
A call that held back only speech its system had not taken yet ran over a minute late on a slow upload, and ended when the phone then heard nothing from the home for 20 s.

In a call trace (`docs/live-voice.md`, "The call trace"), a `piece` line whose `ms` comes much more than 0.1 s after the last one's, with no burst of pieces behind it, is speech a phone never sent.

`PhoneCallTests` (iOS) and `PhoneCallTest` (Android) check the rule on a phone's own session.
Seven seconds of speech leave while no answer comes, twice in one call.
Ten seconds leave when a few answers come between two long waits, and a stall stops it at eight until answers come.
They also check the rule alone, with a home that says when it heard each piece and one that does not.
Over uploads that carry from a fifth to nine tenths of the speech, no more than 20 pieces stay on their way.
A stall of five seconds loses nothing.
`core.connection.test.ts` checks the home's clock over the real connection.
