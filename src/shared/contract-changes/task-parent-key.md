# A part's record carries its parent's key

A task's detail (`inf:tasks:detail`) may carry `parentKey`: the key of the task it is part of.
A window that has the change names that task from it, where it read that task's whole record for the key alone and read it again at each of its changes.
A home without this change sends none, and a newer window reads the parent's record for its key as before.
An older window ignores the field and keeps reading the parent's record.
