# What a move set aside, listed and removed

A move of the first mate, a takeover and a join of the work beside it set folders aside on a computer instead of deleting them, and until now nothing in the app listed or removed them (`src/shared/setAside.ts`; docs/devices.md, "What a move set aside").
A new request, `inf:retention:set-aside:get`, answers each such folder on the first mate's computer and on every computer in reach that runs work: its computer, when it went aside, the space it takes (null while that is still being measured), whether it holds a first mate's own record, and whether something still needs it.
A new request, `inf:retention:set-aside:remove`, deletes one of them for good and answers what is left; it refuses one something still needs.
Both reach views.
A new order, `inf:computer:set-aside`, asks a computer that runs work to remove the folder `remove` names, when it names one, and to answer the folders it has left.
A home sends the order only to a computer that lists this change; a computer without it is left out of the answer.
A computer whose home is older gets no order and keeps its folders.
A view without the change never asks the new requests, and an older home refuses them, which a newer view shows as no row.
