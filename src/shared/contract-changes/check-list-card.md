A crewmate's card sent home (`validationDecision` in `src/shared/workCards.ts`) takes an optional `checks`: further check requests the card asks about on one list with its `request`.
A home without the change would drop them and ask about `request` alone, so a computer that lists several refuses the card first, in words saying to ask about one check per card.
A computer without the change has no `checks` in its card tool and asks about one check per card.
