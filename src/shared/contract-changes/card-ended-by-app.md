Adds `host` to who ended a card (`Card.ended.by`), beside `crewmate` and `firstmate`.
The app sets it on a question its task's close took down before the captain answered, with the line that says how the task ended.
Adds `Card.ended.note`, true on such a card that stands in for its task's closing note, so a view that posts notifications posts one for it.
Such a card carries a `currentUpdateId` of its own, unread until a view reports it (`inf:cards:seen-update`), and any other ended card comes with `currentUpdateSeen` true.
It rides `inf:cards:list` and the `inf:cards` push.
A desktop view whose hello does not list the change reads who ended a card as a closed set, so a home sends it such a card as ended by `firstmate`, without `note`; that view draws only the card's line, in the English saved beside its fact, and one Close.
A phone reads the line alone, so it gets the card as it is, and one whose words lack the line's fact draws the English beside it.
Adds `withTask` to a card's `ended` place (`inf:cards:places`), true when its task's close ended it; a view without it reads the place as before.
