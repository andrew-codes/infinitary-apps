# Panels out of sight

A panel's page that nobody sees hears the computer's pushes by the iPhone's rule (`docs/ios.md`, "Panels"; the kit's `PhonePanelHold`):
none while it is out of sight,
and what it missed as it shows,
or in turn where it acts out of sight or is folded with its header in view:
only what its own reads and store hear,
and of each whole list only the newest.
`PhonePanelHandover` writes it as JSON on a worker thread,
once for all the panels that hear it,
so the UI thread only passes the text to each page.
A folded panel's page stays in the column under its header with no height,
and `PanelPage` asks it after each turn whether it drew all it was handed,
so its header's words are never more than 45 seconds old (`PhonePanelSaid`).
The question waits behind what is still being written (`PhonePanelHandover.then`),
so the page never answers for an update it has not heard.
The 45 seconds are counted on `SystemClock.elapsedRealtime`,
which counts on while the device sleeps.
`PanelPage` decides what its page hears,
and `PanelsModel` keeps the turns while the workspace runs.
