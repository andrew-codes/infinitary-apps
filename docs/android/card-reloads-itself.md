# A card that reloads itself on Android

A body's own code may reload its frame, as a Restart button running `location.reload()` does.
The page shared with the iPhone (`cardHost.ts`) takes the new document as the one that answers, as the Mac's frame controller does:
the old document's reads end, the new one is filled with the picks the body last reported,
and its action calls and picks reach the app (`tests/browser/phone-card-reload.test.ts`).
