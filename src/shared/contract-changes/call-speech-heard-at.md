The answer to a piece of a call's speech (`inf:call:audio`) may say when the home heard the piece: `heardAt`, in milliseconds on the home's own clock, which only runs forward.
The home's answers reach a phone in order behind whatever else the home is sending, so an answer's own arrival says nothing of when the speech arrived; the time between two `heardAt`s does.
An older home leaves it out, and the phone then goes by when answers come; an older phone ignores it.
