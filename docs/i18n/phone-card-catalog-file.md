# The phone's card catalog file

The phone's card and panel hosts (`CardHost.generated.js` and `PanelHost.generated.js`) carry no messages.
Each app keeps one card catalog file beside them, `CardCatalog.generated.js`.
`scripts/generate-phone-cards.ts` builds it from `ios/Infinitary/CardRuntime/cardCatalog.ts` for each app's engine.
It holds the whole compiled catalog, every language in each message, since a saved fact can name any message.
It also holds the language state (`src/shared/i18n/current.ts`).

Every page that runs a host loads the catalog file first, and each host reads both modules from its `PhoneCardCatalog` global.
So the language a host sets is the one its messages read, and a changed word rewrites the catalog file alone.

The compiled tables of every message, `MESSAGES` and `MESSAGE_FILLS`, list one message per line, and the catalog file keeps that layout.
Two changes adding different messages therefore write different lines of it and combine in a batch without a clash (`tests/catalog-merges.test.ts`).
