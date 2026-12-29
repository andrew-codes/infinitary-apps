Each task row of a computer's roster (`inf:session:roster`) may carry `kept`: the newest event number its home told it is kept for good, up to which it has forgotten the task's events.
A home that lost its own place in those events, to a power cut or a save that failed, reads from it which events can no longer reach it, and takes the later ones.
A computer that has let go of none leaves it out.
An older computer sends none either, and its home then waits for events that computer no longer has, as before; an older home drops the field unread.
