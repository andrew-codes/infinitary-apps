# The phone's words in a browser

A paired browser on a phone's screen draws the iPhone app's screens (`docs/browser-door.md`, "On a phone's screen") in the phone apps' own words.
Those messages, named `phone…`, compile into the phone's files alone, so no window loads them.
`PHONE_LAYOUT_MESSAGES` (`src/shared/i18n/phoneLayoutMessages.ts`) names the ones the layout draws, and the window's modules carry each of them in every language.

- Run `node scripts/generate-messages.ts --compiled` after adding a name.
- A name the list lacks fails the typecheck where the layout calls it.
- The tables of saved facts leave them out, since no saved fact names a phone message.
