# Why Wrapped could not read its numbers

A new request, `inf:usage:wrapped-refusal`, answers why the home's last read of a period's Wrapped numbers failed: `slow`, `stopped`, `unopened` or `failed`, or null when none failed since the last one read.
A window asks it only after its own second read of the period failed.
A window whose home is older gets the request refused, and says only that the numbers could not be read.
An older window never sends the request.
The reasons are an open list: a window shows one it does not know as no reason.
