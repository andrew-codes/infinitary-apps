# Community in Settings

Community is the last row under First mate, as on the iPhone (`docs/ios.md`, "Community").
It holds the runbooks and panels people share, with a search and Add, then GitHub, Discord and X (`PhoneCommunity`, `CommunityPage.kt`).
Add closes Settings and shows the computer's consent card on Home once that card has reached the phone, unless the person left the page first.
Each link opens in the phone's browser with no computer in reach.

`PhoneCommunityTest` checks, on a real session over a stand-in computer, that no add leaves a phone that may only read, is out of reach or is joined to a computer too old for the list.
