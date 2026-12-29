# Batch checks told apart

Adds the optional `cancelled` list and `firstFailed` name to a held batch of `batches.list`: which of the hold's `checks` were cancelled before they finished, and which failed first; `checks` keeps every one of them.
Adds the optional `cancelled` count to an open batch's checks reading, whose `failed` then counts only the checks that failed, each name once, and whose `passed` leaves skipped checks out.
Adds the optional `checks` to a batch status and to a settle card's batch check: the check that failed first and how many came after it, or only a count where no first one is known.
Adds the optional `skipped` list to a send-back's fact: which of its `notRun` checks the project skipped there.
A side without the change ignores the fields and names every check that did not pass as it did before.
A view of a home without the change gets none of them, so it says how many checks did not pass, by name and with no first failure.
