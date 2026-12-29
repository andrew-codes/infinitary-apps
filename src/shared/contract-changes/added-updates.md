# What the public list last said of an added panel or runbook

A runbook view may carry `added`: the author, source and version of a runbook added from elsewhere, a newer listed version, a card waiting, a withdrawal and whether it is stopped; an older view shows its row as before.
Adds the request `inf:settings:added-panels:get`, which answers the same for each added panel, and `inf:settings:added-panels:remove`, which removes one by its record.
Adds the request `inf:settings:added:update`, which asks for an added item's newest listed version, and `inf:settings:added:turn-on`, which turns back on one withdrawn as harmful.
Adds the push `inf:settings:added:changed`, with no payload, when what the list says of one changed, so open rows read again; an older window ignores it and reads them when the page next opens.
An off panel may carry `stopped` when a harmful withdrawal keeps an added panel from serving; an older view lists it with Remove and no word beside it.
A window or phone on an older home shows no update, withdrawal or Turn back on, and an older window or phone never sends these.
