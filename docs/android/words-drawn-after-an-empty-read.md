# Words drawn after an empty read

Android System WebView 133 keeps a copy of each accessibility node it has handed out.
An element that held nothing and is given its first content does not clear its parent's copy, so TalkBack goes on reading the parent as empty while the content is on screen.
A panel read before its data came would so stay its frame's title and nothing in it.

So `PanelPage` passes `rebuildsAccessibility` with the mount, as a card body's page does (`docs/android.md`, "Home").
The frame's bridge then rebuilds its document's accessibility tree as it first draws, and again each time an empty element is given its first content (`rebuildAccessibility` on `initialize`).
Words replaced in one step, such as a ticking clock's, rebuild nothing.
Nothing on screen changes, and accessibility focus stays on the element it was on.

The Android check's `panel-card-read` part reads a panel's card on Home each time its page is made (`PanelCardReadJourney`).
The iPhone's web view keeps no such copies, so the iPhone app leaves the rebuild off.
