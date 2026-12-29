# A card's press changes the setting

From the captain's ask that the person only grants permission and never does mechanical steps by hand.
Four acts in Settings now run from the press on the app's own card.
The `device-ability` line says app_change puts up one card that says what turning the switch does, and only the captain's press on it changes it, where it said the card opened that computer's row; for a computer's last switch, the card asks to remove the computer instead.
The new `device-scheduler` line offers turning a computer's System resource scheduler on or off the same way, saying what happens to runs waiting there.
The `standby-keep` line says the captain's press on its card starts the copy.
The `kept-job-forget` line says the captain's press on its card takes the job off the list.
The `copy-stop` line says starting a copy is `standby-keep`'s card.
A new wake, `setting-change`, tells the first mate once how a press went.
Each line is read through `app_state`, so the fixed context does not grow.
These lines are not in the prompt or a tool's description: `node scripts/served-sentences.ts` lists no served sentence removed or altered.
