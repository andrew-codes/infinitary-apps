# A tapped page leaves

A tap in a card's body or a panel's page gives that page the focus (`docs/android.md`, "Home").
`PressPage` holds both, and has a page that holds focus give it up before Compose takes the page out of the window.

Android asks the window to focus again as it removes the view that holds focus, and Compose removes a view while it applies a frame's changes.
Compose answers with a search for the next control, which measures Home's row at once when it finds none on the way.
That measure could take over a neighbouring card whose own changes from the same frame were not applied yet, and Compose then ended the app with "pending composition has not been applied".

The workspace takes the focus back afterwards, as when any control holding it goes away.
So the keys that turn the row also work from a card whose page holds focus, where the search used to focus the leaving card's reply field and hold the row on that card.
A new holder of a page that takes focus as it is pressed (`PressWebView`) in a row or a list uses `PressPage` too.

`TappedCardLeavesTest` covers both on the JVM with a stand-in for the web view.
