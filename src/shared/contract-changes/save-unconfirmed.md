A change the home made, though its disk did not confirm the save, is answered `ok: true` with its value and `unconfirmed: true`, so a view shows the change as made and says that a power cut could undo it.
A card's press answers before the work it starts is saved, so a refused save of that work is told to every view by the push `inf:save:unconfirmed`, whose payload is empty.
Only a view is told so: a computer that runs work still reads a refusal, and keeps what it told the home to tell it again.
An older view reads the answer as made, passes the push over, and says nothing about the disk.
An older home never sends `unconfirmed` or the push.
