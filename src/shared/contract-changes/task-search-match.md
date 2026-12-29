# Earlier work found by its words

`inf:tasks:search` finds finished work by words anywhere in its record: its key, title and goal as before, then its reports, cards, card answers, the captain's messages and thread replies, ranked by the record's word index.
Each row may carry `match`: `in` names the place, `ref` that place's id where it has one, and `snippet` the words around the match on one line, absent for a match in the key or title.
The rows come best first, no longer newest closed first throughout: a key typed whole, then the finds from before in their old order, then the ranked ones.
`in` is an open list (`VIEW_OPEN_LISTS`): a view reads a place it cannot name as `title`, which draws no line.
A view from before draws the rows without saying why they matched, in its own order.
A view with this change reads an older home's rows, which carry no `match`, as before.
